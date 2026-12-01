from datetime import date, datetime, time
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Text,
    Time,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, BaseMixin


class ExternalCalendarFeed(BaseMixin, Base):
    """A calendar the user subscribes to by its `.ics` address (Google, Outlook, a team's
    schedule). The server fetches it every 15 to 30 minutes into `external_calendar_events`;
    its events show read-only on the Calendar and Home while `visible`.

    `last_error` is why the last refresh failed (None after a good one); the cache keeps
    the events of the last good one. `etag` lets an unchanged calendar answer 304.
    """

    __tablename__ = "external_calendar_feeds"
    __table_args__ = (
        CheckConstraint("length(name) BETWEEN 1 AND 100", name="name_length"),
        CheckConstraint("length(url) BETWEEN 1 AND 2000", name="url_length"),
        CheckConstraint("length(color) BETWEEN 1 AND 50", name="color_length"),
        CheckConstraint("last_error IS NULL OR length(last_error) <= 500", name="error_length"),
    )

    name: Mapped[str] = mapped_column(Text)
    url: Mapped[str] = mapped_column(Text)
    color: Mapped[str] = mapped_column(Text, default="blue", server_default="blue")
    visible: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    last_error: Mapped[str | None] = mapped_column(Text)
    # The last refresh that worked, and the last one tried (which picks the next to run).
    last_fetched_at: Mapped[datetime | None] = mapped_column(DateTime)
    last_attempted_at: Mapped[datetime | None] = mapped_column(DateTime)
    etag: Mapped[str | None] = mapped_column(Text)


class ExternalCalendarEvent(BaseMixin, Base):
    """One occurrence of a subscribed calendar's event, cached from 3 months back to 12
    ahead. Times are the user's floating local times, as events' are: they are converted
    when the calendar is fetched. `end_date` is the last day it covers (inclusive)."""

    __tablename__ = "external_calendar_events"
    __table_args__ = (
        CheckConstraint("length(uid) BETWEEN 1 AND 500", name="uid_length"),
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("location IS NULL OR length(location) <= 300", name="location_length"),
        CheckConstraint("notes IS NULL OR length(notes) <= 5000", name="notes_length"),
        CheckConstraint("end_date >= start_date", name="end_after_start"),
        CheckConstraint("end_time IS NULL OR start_time IS NOT NULL", name="end_time_needs_start"),
        Index("ix_external_calendar_events_feed_dates", "feed_id", "start_date", "end_date"),
    )

    feed_id: Mapped[UUID] = mapped_column(
        ForeignKey("external_calendar_feeds.id", ondelete="CASCADE")
    )
    uid: Mapped[str] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text)
    location: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date] = mapped_column(Date)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
