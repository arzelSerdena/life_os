from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, Index, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TenantMixin, new_id

ENTITY_TYPES = (
    "life_area",
    "project",
    "task_template",
    "task",
    "subtask",
    "event",
    "event_exception",
    "metric",
    "metric_entry",
    "routine",
    "routine_step",
    "routine_log",
    "duration_preset",
    "block_step",
    "block_template",
    "block_schedule",
)


class StatusChange(TenantMixin, Base):
    """One field change, so a whole batch can be undone.

    No foreign keys on purpose: it records rows from many tables. Has only changed_at.
    """

    __tablename__ = "status_changes"
    __table_args__ = (
        CheckConstraint(
            "entity_type IN (" + ", ".join(f"'{name}'" for name in ENTITY_TYPES) + ")",
            name="entity_type_values",
        ),
        Index("idx_status_changes_batch", "batch_id"),
        Index("idx_status_changes_entity", "entity_type", "entity_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    batch_id: Mapped[str] = mapped_column(Text)
    entity_type: Mapped[str] = mapped_column(Text)
    entity_id: Mapped[UUID]
    field: Mapped[str] = mapped_column(Text)
    old_value: Mapped[str | None] = mapped_column(Text)
    new_value: Mapped[str | None] = mapped_column(Text)
    changed_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
