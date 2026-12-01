from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, Index, Text, false, func, true
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TenantMixin


class CalendarFeed(TenantMixin, Base):
    """A user's outbound calendar feed: one row per user, made when they turn it on.

    `token` is the secret part of the public `.ics` URL that calendar apps subscribe to
    (`/api/calendar/feed/<token>.ics`). Regenerating the link replaces it, so the old URL
    stops working. The flags pick what the feed holds.
    """

    __tablename__ = "calendar_feed_tokens"
    __table_args__ = (
        CheckConstraint("length(token) BETWEEN 32 AND 128", name="token_length"),
        Index("uq_calendar_feed_tokens_token", "token", unique=True),
    )

    user_id: Mapped[str] = mapped_column(Text, primary_key=True)
    token: Mapped[str] = mapped_column(Text)
    include_events: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    include_timed_tasks: Mapped[bool] = mapped_column(Boolean, default=True, server_default=true())
    include_all_day_tasks: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    include_blocks: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )
