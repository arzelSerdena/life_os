from datetime import date, datetime, time
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Text,
    Time,
    func,
)
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, BaseMixin, SoftDeleteMixin
from app.models.ownership import PRIORITY_CHECK, optional_owner_checks, project_owner_keys
from app.models.search import search_column, search_index

if TYPE_CHECKING:
    from app.models.tag import Tag

STATUS_CHECKS = (
    CheckConstraint("status IN ('todo', 'done', 'cancelled')", name="status_values"),
    CheckConstraint("(status = 'done') = (completed_at IS NOT NULL)", name="done_timestamp"),
    CheckConstraint(
        "(status = 'cancelled') = (cancelled_at IS NOT NULL)", name="cancelled_timestamp"
    ),
)
# Subtasks are a plain checklist: to do or done.
SUBTASK_STATUS_CHECKS = (
    CheckConstraint("status IN ('todo', 'done')", name="status_values"),
    CheckConstraint("(status = 'done') = (completed_at IS NOT NULL)", name="done_timestamp"),
)


class Task(SoftDeleteMixin, BaseMixin, Base):
    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("notes IS NULL OR length(notes) <= 50000", name="notes_length"),
        CheckConstraint(PRIORITY_CHECK, name="priority_values"),
        CheckConstraint(
            "scheduled_time IS NULL OR scheduled_date IS NOT NULL",
            name="scheduled_time_needs_date",
        ),
        CheckConstraint(
            "scheduled_end_time IS NULL OR scheduled_time IS NOT NULL",
            name="scheduled_end_time_needs_start",
        ),
        CheckConstraint(
            "scheduled_end_time IS NULL OR scheduled_end_time >= scheduled_time",
            name="scheduled_end_time_after_start",
        ),
        CheckConstraint("due_time IS NULL OR due_date IS NOT NULL", name="due_time_needs_date"),
        CheckConstraint("rollover_count >= 0", name="rollover_count"),
        CheckConstraint(
            "estimate_minutes IS NULL OR estimate_minutes BETWEEN 1 AND 1440",
            name="estimate_minutes",
        ),
        # Only occurrences of a repeating template have an occurrence date
        CheckConstraint(
            "occurrence_date IS NULL OR template_id IS NOT NULL", name="occurrence_needs_template"
        ),
        *STATUS_CHECKS,
        *optional_owner_checks(),
        *project_owner_keys("tasks", with_section=True),
        Index("idx_tasks_life_area", "life_area_id"),
        Index("idx_tasks_project", "project_id", "life_area_id"),
        Index("idx_tasks_section", "section_id", "project_id"),
        Index("idx_tasks_scheduled_date", "scheduled_date"),
        Index("idx_tasks_due_date", "due_date"),
        # Not partial on deleted_at: an occurrence in the Trash must never be made again.
        Index("uq_tasks_occurrence", "template_id", "occurrence_date", unique=True),
        Index("idx_tasks_deleted", "deleted_at", postgresql_where="deleted_at IS NOT NULL"),
        # Every list is one user's live tasks, then by day, status or project.
        Index("idx_tasks_user_scheduled", "user_id", "deleted_at", "scheduled_date"),
        Index("idx_tasks_user_status", "user_id", "deleted_at", "status"),
        Index("idx_tasks_user_project", "user_id", "project_id", "deleted_at"),
        search_index("tasks"),
    )

    life_area_id: Mapped[UUID | None] = mapped_column(ForeignKey("life_areas.id"))
    project_id: Mapped[UUID | None]
    section_id: Mapped[UUID | None]
    template_id: Mapped[UUID | None] = mapped_column(ForeignKey("task_templates.id"))
    occurrence_date: Mapped[date | None] = mapped_column(Date)
    title: Mapped[str] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="todo", server_default="todo")
    priority: Mapped[str] = mapped_column(Text, default="none", server_default="none")
    scheduled_date: Mapped[date | None] = mapped_column(Date)
    scheduled_time: Mapped[time | None] = mapped_column(Time)
    scheduled_end_time: Mapped[time | None] = mapped_column(Time)
    due_date: Mapped[date | None] = mapped_column(Date)
    due_time: Mapped[time | None] = mapped_column(Time)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    # A rough length; also how long the task is when dragged onto the Calendar.
    estimate_minutes: Mapped[int | None]
    rollover_count: Mapped[int] = mapped_column(default=0, server_default="0")
    search_vector = search_column("title", "notes")

    subtasks: Mapped[list[Subtask]] = relationship(
        order_by="(Subtask.sort_order, Subtask.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    # Read-only: tags are set through `TaskTag` rows (services/tags.py). Every load of tasks
    # fetches their tags in one more query.
    tags: Mapped[list[Tag]] = relationship(
        secondary="task_tags", viewonly=True, lazy="selectin", order_by="Tag.name"
    )

    @hybrid_property
    def placement_date(self) -> date | None:  # pyright: ignore[reportRedeclaration]
        """The day the task sits on: its scheduled date, else its due date (never stored)."""
        return self.scheduled_date or self.due_date

    @placement_date.inplace.expression
    @classmethod
    def _placement_date_expression(cls) -> ColumnElement[date | None]:
        return func.coalesce(cls.scheduled_date, cls.due_date)


class Subtask(BaseMixin, Base):
    """A checklist item on a task. One level deep and never scheduled."""

    __tablename__ = "subtasks"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        *SUBTASK_STATUS_CHECKS,
        Index("idx_subtasks_task", "task_id"),
        search_index("subtasks"),
    )

    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="todo", server_default="todo")
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    search_vector = search_column("title")
