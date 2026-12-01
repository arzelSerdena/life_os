from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Text,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BaseMixin, SoftDeleteMixin
from app.models.search import search_column, search_index


class Project(SoftDeleteMixin, BaseMixin, Base):
    """A body of work, in a life area or standalone. On hold pauses it without closing it."""

    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("notes IS NULL OR length(notes) <= 50000", name="notes_length"),
        CheckConstraint(
            "status IN ('active', 'on_hold', 'done', 'cancelled')", name="status_values"
        ),
        CheckConstraint(
            "start_date IS NULL OR due_date IS NULL OR due_date >= start_date",
            name="due_after_start",
        ),
        CheckConstraint("(status = 'done') = (completed_at IS NOT NULL)", name="done_timestamp"),
        CheckConstraint(
            "(status = 'cancelled') = (cancelled_at IS NOT NULL)", name="cancelled_timestamp"
        ),
        # Target of the composite keys that keep items in their project's life area
        UniqueConstraint("id", "life_area_id"),
        CheckConstraint(
            "parent_project_id IS NULL OR parent_project_id <> id", name="no_self_parent"
        ),
        CheckConstraint(
            "parent_project_id IS NULL OR NOT metrics_enabled", name="no_subproject_metrics"
        ),
        ForeignKeyConstraint(
            ["parent_project_id"], ["projects.id"], name="fk_projects_parent_exists"
        ),
        ForeignKeyConstraint(
            ["parent_project_id", "life_area_id"],
            ["projects.id", "projects.life_area_id"],
            onupdate="CASCADE",
        ),
        Index("idx_projects_life_area", "life_area_id"),
        Index("idx_projects_parent", "parent_project_id", "life_area_id"),
        Index("idx_projects_deleted", "deleted_at", postgresql_where="deleted_at IS NOT NULL"),
        search_index("projects"),
    )

    life_area_id: Mapped[UUID | None] = mapped_column(ForeignKey("life_areas.id"))
    parent_project_id: Mapped[UUID | None]
    title: Mapped[str] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    # When work starts; without one, the project counts from the day it was created.
    start_date: Mapped[date | None] = mapped_column(Date)
    due_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(Text, default="active", server_default="active")
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
    metrics_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    search_vector = search_column("title", "notes")

    @property
    def is_open(self) -> bool:
        """Whether items can be added: active or on hold, not done or cancelled."""
        return self.status in ("active", "on_hold")


class ProjectSection(BaseMixin, Base):
    """A plain grouping of tasks inside a project. Sections never move between projects."""

    __tablename__ = "project_sections"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        # Target of the composite keys that keep a task's section inside its project
        UniqueConstraint("id", "project_id"),
        Index("idx_project_sections_project", "project_id"),
    )

    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id"))
    title: Mapped[str] = mapped_column(Text)
    sort_order: Mapped[int] = mapped_column(default=0, server_default="0")
