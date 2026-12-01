from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BaseMixin, SoftDeleteMixin, TenantMixin
from app.models.search import search_column, search_index


class Tag(SoftDeleteMixin, BaseMixin, Base):
    """A label on tasks and events. Names are unique per user whatever their case.

    Deleting or merging a tag sets `deleted_at` and drops its links; the 30-day Trash purge
    removes the row. A deleted tag's name is free again at once.
    """

    __tablename__ = "tags"
    __table_args__ = (
        CheckConstraint("length(name) BETWEEN 1 AND 40", name="name_length"),
        CheckConstraint("name !~ '[[:space:]#,]'", name="name_characters"),
        Index(
            "uq_tags_user_name",
            "user_id",
            func.lower(text("name")),
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
        search_index("tags"),
    )

    name: Mapped[str] = mapped_column(Text)
    # A palette key (as a life area's), or None for neutral grey.
    color: Mapped[str | None] = mapped_column(Text)
    search_vector = search_column("name")


class TaskTag(TenantMixin, Base):
    __tablename__ = "task_tags"
    __table_args__ = (Index("idx_task_tags_tag", "tag_id"),)

    task_id: Mapped[UUID] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[UUID] = mapped_column(
        ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True
    )


class EventTag(TenantMixin, Base):
    __tablename__ = "event_tags"
    __table_args__ = (Index("idx_event_tags_tag", "tag_id"),)

    event_id: Mapped[UUID] = mapped_column(
        ForeignKey("events.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[UUID] = mapped_column(
        ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True
    )
