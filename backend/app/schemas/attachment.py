from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.schemas.common import UtcDatetime

AttachmentStatus = Literal["pending", "confirmed"]


class AttachmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    task_id: UUID
    filename: str
    mime_type: str
    size_bytes: int
    status: AttachmentStatus
    created_at: UtcDatetime
    # A signed download link for a confirmed file (it expires within the hour; read the
    # list again for a fresh one). An image's link serves it as an image, for thumbnails.
    url: str | None = None
    is_image: bool = False


class AttachmentPresign(BaseModel):
    """Ask to upload one file to a task. Sizes over 10 MB, or past the storage quota, are
    refused with 413 before anything is signed."""

    model_config = ConfigDict(extra="forbid")

    task_id: UUID
    filename: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
    content_type: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            to_lower=True,
            max_length=255,
            pattern=r"^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$",
        ),
    ] = "application/octet-stream"
    size: Annotated[int, Field(ge=0)]


class SignedUploadRead(BaseModel):
    """Send the file's bytes to `url` with `method` and exactly these headers."""

    url: str
    method: Literal["PUT"]
    headers: dict[str, str]
    expires_in: int


class AttachmentUpload(BaseModel):
    attachment: AttachmentRead
    upload: SignedUploadRead


class AttachmentDownload(BaseModel):
    url: str
