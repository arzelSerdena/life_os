from datetime import date, time
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.schemas.common import UtcDatetime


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


# A life area palette key ("blue", "teal", "rose" and so on).
CalendarColor = Annotated[str, StringConstraints(pattern="^[a-z]{1,30}$")]


class ExternalCalendarRead(BaseModel):
    """A subscribed calendar. `last_error` says why the last refresh failed (None when it
    worked); `last_fetched_at` is the last refresh that worked."""

    id: UUID
    name: str
    url: str
    color: str
    visible: bool
    last_error: str | None
    last_fetched_at: UtcDatetime | None
    event_count: int


class ExternalCalendarCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    color: CalendarColor = "blue"


class ExternalCalendarUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
        | None
    ) = None
    url: (
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
        | None
    ) = None
    color: CalendarColor | None = None
    visible: bool | None = None


class ExternalEventRead(BaseModel):
    """An occurrence from a subscribed calendar: read-only, shown in its calendar's colour.
    Times are local, like events'; `end_date` is the last day it covers."""

    id: UUID
    calendar_id: UUID
    calendar_name: str
    color: str
    title: str
    location: str | None
    notes: str | None
    start_date: date
    end_date: date
    start_time: time | None
    end_time: time | None
    is_external: Literal[True] = True

    @classmethod
    def of(cls, found: Any) -> Self:
        """From `ics_inbound.ExternalOccurrence`."""
        event, feed = found.event, found.feed
        return cls(
            id=event.id,
            calendar_id=feed.id,
            calendar_name=feed.name,
            color=feed.color,
            title=event.title,
            location=event.location,
            notes=event.notes,
            start_date=event.start_date,
            end_date=event.end_date,
            start_time=event.start_time,
            end_time=event.end_time,
        )
