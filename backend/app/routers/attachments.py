from typing import Any
from uuid import UUID

from fastapi import APIRouter, status

from app.db import SessionDep
from app.rate_limit import rate_limit
from app.schemas.attachment import (
    AttachmentDownload,
    AttachmentPresign,
    AttachmentRead,
    AttachmentUpload,
    SignedUploadRead,
)
from app.schemas.common import ErrorResponse
from app.services import attachments as service

router = APIRouter(prefix="/api", tags=["attachments"])

NOT_FOUND: dict[int | str, dict[str, Any]] = {404: {"model": ErrorResponse}}
CONFLICT: dict[int | str, dict[str, Any]] = {409: {"model": ErrorResponse}}
TOO_LARGE: dict[int | str, dict[str, Any]] = {413: {"model": ErrorResponse}}


@router.post(
    "/attachments/presign",
    status_code=status.HTTP_201_CREATED,
    responses={**NOT_FOUND, **TOO_LARGE},
    dependencies=[rate_limit("uploads", 60)],
)
def presign_attachment(session: SessionDep, data: AttachmentPresign) -> AttachmentUpload:
    """Start uploading a file to a task: a pending attachment and where to send the bytes.
    Confirm it once the upload is done."""
    attachment, upload = service.presign(session, data)
    return AttachmentUpload(
        attachment=service.read(attachment),
        upload=SignedUploadRead(
            url=upload.url,
            method=upload.method,
            headers=upload.headers,
            expires_in=upload.expires_in,
        ),
    )


@router.post(
    "/attachments/{attachment_id}/confirm",
    responses={**NOT_FOUND, **CONFLICT, **TOO_LARGE},
)
def confirm_attachment(session: SessionDep, attachment_id: UUID) -> AttachmentRead:
    """The upload is done: check the file arrived and list it on its task."""
    return service.read(service.confirm(session, attachment_id))


@router.get("/attachments/{attachment_id}/download", responses={**NOT_FOUND, **CONFLICT})
def download_attachment(session: SessionDep, attachment_id: UUID) -> AttachmentDownload:
    """A fresh signed link that downloads the file (it expires within the hour)."""
    return AttachmentDownload(url=service.download_url(session, attachment_id))


@router.delete(
    "/attachments/{attachment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=NOT_FOUND,
)
def delete_attachment(session: SessionDep, attachment_id: UUID) -> None:
    """Delete a file for good (files don't go to the Trash)."""
    service.delete_attachment(session, attachment_id)


@router.get("/tasks/{task_id}/attachments", responses=NOT_FOUND)
def list_task_attachments(session: SessionDep, task_id: UUID) -> list[AttachmentRead]:
    """A task's files, oldest first, each with a download link."""
    return [service.read(attachment) for attachment in service.list_for_task(session, task_id)]
