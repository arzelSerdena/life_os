from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.task import Priority, TaskStatus


class JsonImportResult(BaseModel):
    mode: Literal["merge", "replace"]
    # Rows added, and rows left out: already there (merge), or pointing at nothing.
    imported: int
    skipped: int
    tables: dict[str, int]


class CsvMapping(BaseModel):
    """The file's column for each task field, or None to leave the field empty."""

    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    notes: str | None = None
    status: str | None = None
    priority: str | None = None
    scheduled_date: str | None = None
    due_date: str | None = None
    tags: str | None = None
    project: str | None = None
    area: str | None = None
    estimate_minutes: str | None = None


class CsvImportRequest(BaseModel):
    """The CSV file's text. Without a mapping, the columns are mapped by their headers."""

    model_config = ConfigDict(extra="forbid")

    content: str = Field(max_length=10_000_000)
    mapping: CsvMapping | None = None
    # Also tag every imported task import-YYYY-MM-DD, to find (or undo) the import later.
    tag_imported: bool = False


class CsvPreviewRow(BaseModel):
    title: str
    notes: str | None
    status: TaskStatus
    priority: Priority
    scheduled_date: date | None
    due_date: date | None
    tags: list[str]
    # Where the task will go: a project's or area's name, or "Inbox".
    owner: str
    estimate_minutes: int | None
    warnings: list[str]


class CsvPreview(BaseModel):
    source: Literal["evern", "todoist", "ticktick", "generic"]
    headers: list[str]
    mapping: CsvMapping
    # Rows that will become tasks, and rows left out (no title, or not a task).
    total: int
    skipped: int
    rows: list[CsvPreviewRow]
    tag: str


class CsvImportResult(BaseModel):
    created: int
    skipped: int
    tag: str | None
