from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class CalendarFeedRead(BaseModel):
    """The calendar feed. `path` is the secret link's path, None while the feed is off."""

    enabled: bool
    path: str | None
    include_events: bool
    include_timed_tasks: bool
    include_all_day_tasks: bool
    include_blocks: bool


class CalendarFeedUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    include_events: bool | None = None
    include_timed_tasks: bool | None = None
    include_all_day_tasks: bool | None = None
    include_blocks: bool | None = None


class IcsImportRequest(BaseModel):
    """The `.ics` file's text, and the life area its events go to (none: the Inbox)."""

    model_config = ConfigDict(extra="forbid")

    content: str = Field(max_length=10_000_000)
    life_area_id: UUID | None = None


class IcsImportResult(BaseModel):
    imported: int
    # Already here (same UID), so skipped.
    duplicates: int
    # Couldn't be read, so skipped; `messages` says why for the first few.
    warnings: int
    messages: list[str]
