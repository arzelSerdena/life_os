"""Files on tasks. The bytes never pass through the API (see `app.storage`):

1. `presign` checks the size and the user's quota, makes a `pending` row and signs an
   upload URL for the object the row names;
2. the browser uploads the file straight to storage;
3. `confirm` checks the object arrived and makes the row `confirmed`.

Only confirmed files are listed. A pending row nobody confirms is cleared, with any object
it got, by the daily cron purge (`purge_pending`). Deleting a file is for good. Files on a
task in the Trash stay until the task is purged; `delete_objects` then removes them from
storage (the rows go with the task by the foreign key's cascade).
"""

import logging
from collections.abc import Iterable, Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import ConflictError, NotFoundError, TooLargeError
from app.models import Attachment, Task
from app.models.base import new_id
from app.schemas.attachment import AttachmentPresign, AttachmentRead
from app.storage import (
    INLINE_IMAGE_TYPES,
    MAX_FILE_BYTES,
    SignedUpload,
    Storage,
    StorageError,
    get_storage,
    object_key,
)
from app.tenancy import current_user_id

logger = logging.getLogger(__name__)

MB = 1024 * 1024


def presign(
    session: Session, data: AttachmentPresign, storage: Storage | None = None
) -> tuple[Attachment, SignedUpload]:
    task = _get_task(session, data.task_id)
    if data.size > MAX_FILE_BYTES:
        raise TooLargeError(f"Files can be at most {MAX_FILE_BYTES // MB} MB.")
    quota = get_settings().storage_quota_bytes
    if used_bytes(session) + data.size > quota:
        raise TooLargeError(
            f"Your files are using all {_size_text(quota)} of your storage. "
            "Delete some to make room."
        )
    attachment_id = new_id()
    attachment = Attachment(
        id=attachment_id,
        task_id=task.id,
        filename=data.filename,
        mime_type=data.content_type,
        size_bytes=data.size,
        storage_key=object_key(current_user_id(session), str(attachment_id), data.filename),
        status="pending",
    )
    upload = (storage or get_storage()).sign_upload(
        attachment.storage_key, content_type=data.content_type, size=data.size
    )
    # The row exists before the browser gets the URL, so every object has a row naming it.
    session.add(attachment)
    session.commit()
    session.refresh(attachment)
    return attachment, upload


def confirm(session: Session, attachment_id: UUID, storage: Storage | None = None) -> Attachment:
    """Mark an upload done once its object is in storage. Confirming twice is fine."""
    attachment = get_attachment(session, attachment_id)
    if attachment.status == "confirmed":
        return attachment
    storage = storage or get_storage()
    size = storage.size(attachment.storage_key)
    if size is None:
        raise ConflictError("The file hasn't finished uploading. Try again.")
    if size > MAX_FILE_BYTES:
        storage.delete([attachment.storage_key])
        session.delete(attachment)
        session.commit()
        raise TooLargeError(f"Files can be at most {MAX_FILE_BYTES // MB} MB.")
    attachment.size_bytes = size
    attachment.status = "confirmed"
    session.commit()
    session.refresh(attachment)
    return attachment


def list_for_task(session: Session, task_id: UUID) -> Sequence[Attachment]:
    """A task's confirmed files, oldest first."""
    _get_task(session, task_id)
    return session.scalars(
        select(Attachment)
        .where(Attachment.task_id == task_id, Attachment.status == "confirmed")
        .order_by(Attachment.created_at, Attachment.id)
    ).all()


def download_url(session: Session, attachment_id: UUID, storage: Storage | None = None) -> str:
    attachment = get_attachment(session, attachment_id)
    if attachment.status != "confirmed":
        raise ConflictError("The file hasn't finished uploading.")
    return _sign_download(attachment, storage or get_storage())


def delete_attachment(
    session: Session, attachment_id: UUID, storage: Storage | None = None
) -> None:
    """Delete a file for good: its row, then its object."""
    attachment = get_attachment(session, attachment_id)
    key = attachment.storage_key
    session.delete(attachment)
    session.commit()
    delete_objects([key], storage)


def read(attachment: Attachment, storage: Storage | None = None) -> AttachmentRead:
    """The API's view of a file, with a fresh download link once it is confirmed."""
    result = AttachmentRead.model_validate(attachment)
    result.is_image = attachment.mime_type in INLINE_IMAGE_TYPES
    if attachment.status == "confirmed":
        result.url = _sign_download(attachment, storage or get_storage())
    return result


def used_bytes(session: Session) -> int:
    """What the user's files take up, pending uploads and files on trashed tasks included."""
    return int(session.scalar(select(func.coalesce(func.sum(Attachment.size_bytes), 0))) or 0)


def get_attachment(session: Session, attachment_id: UUID) -> Attachment:
    attachment = session.get(Attachment, attachment_id)
    # A file on a task in the Trash is out of reach with it.
    if attachment is None or session.get(Task, attachment.task_id) is None:
        raise NotFoundError(f"Attachment {attachment_id} not found")
    return attachment


# ---------- clean-up


def keys_for_tasks(session: Session, task_ids: Iterable[UUID]) -> list[str]:
    """The stored objects of these tasks' files (pending ones too), before the tasks go."""
    ids = list(task_ids)
    if not ids:
        return []
    return list(session.scalars(select(Attachment.storage_key).where(Attachment.task_id.in_(ids))))


def purge_pending(session: Session, cutoff: datetime, storage: Storage | None = None) -> int:
    """Delete uploads started before `cutoff` and never confirmed, with any object they
    got. The cron runs this for every user (a system session) with now minus a day."""
    keys = list(
        session.scalars(
            select(Attachment.storage_key).where(
                Attachment.status == "pending", Attachment.created_at < cutoff
            )
        )
    )
    if not keys:
        return 0
    session.execute(delete(Attachment).where(Attachment.storage_key.in_(keys)))
    session.commit()
    delete_objects(keys, storage)
    return len(keys)


def delete_objects(keys: Sequence[str], storage: Storage | None = None) -> None:
    """Remove objects whose rows are already gone. A storage failure is logged, not
    raised: the rows are deleted either way, and deleting the account clears the user's
    whole folder."""
    if not keys:
        return
    try:
        (storage or get_storage()).delete(keys)
    except StorageError:
        logger.warning("Couldn't delete %d stored files", len(keys), exc_info=True)


def _get_task(session: Session, task_id: UUID) -> Task:
    task = session.get(Task, task_id)
    if task is None:
        raise NotFoundError(f"Task {task_id} not found")
    return task


def _sign_download(attachment: Attachment, storage: Storage) -> str:
    return storage.sign_download(
        attachment.storage_key, filename=attachment.filename, content_type=attachment.mime_type
    )


def _size_text(size: int) -> str:
    if size >= 1024 * MB:
        return f"{size / (1024 * MB):g} GB"
    return f"{size // MB} MB"
