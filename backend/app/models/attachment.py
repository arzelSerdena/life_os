from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, Text, func, select, text
from sqlalchemy.orm import Mapped, column_property, mapped_column

from app.models.base import Base, BaseMixin
from app.models.task import Task


class Attachment(BaseMixin, Base):
    """A file on a task. The file itself lives in storage (`app.storage`) under
    `storage_key`; the browser uploads and downloads it with signed URLs.

    A row is made `pending` before the upload URL is handed out, so every stored object has
    a row that names it. Confirming checks the object is there and makes it `confirmed`;
    only confirmed files are listed. Pending rows older than a day are cleared by the cron
    purge with their objects. Deleting a file is for good (no Trash); a task's files go
    with it when the task is purged from the Trash.
    """

    __tablename__ = "attachments"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'confirmed')", name="status_values"),
        CheckConstraint("length(filename) BETWEEN 1 AND 255", name="filename_length"),
        CheckConstraint("length(mime_type) BETWEEN 1 AND 255", name="mime_type_length"),
        CheckConstraint("size_bytes BETWEEN 0 AND 10485760", name="size_bytes"),
        Index("idx_attachments_task", "task_id"),
        Index("uq_attachments_storage_key", "storage_key", unique=True),
        Index(
            "idx_attachments_pending",
            "created_at",
            postgresql_where=text("status = 'pending'"),
        ),
    )

    task_id: Mapped[UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    filename: Mapped[str] = mapped_column(Text)
    mime_type: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int]
    storage_key: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="pending", server_default="pending")


# How many confirmed files a task has, read with the task in the same SELECT (no extra
# query), for the paperclip on cards.
Task.attachment_count = column_property(  # pyright: ignore[reportAttributeAccessIssue]
    select(func.count(Attachment.id))
    .where(Attachment.task_id == Task.id, Attachment.status == "confirmed")
    .correlate_except(Attachment)
    .scalar_subquery(),
)
