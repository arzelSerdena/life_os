from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Text, false, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TenantMixin


class AppSettings(TenantMixin, Base):
    """One user's settings: one row per user, made on their first request
    (`app.services.app_settings.ensure_settings`). Named so it doesn't clash with
    `app.config.Settings`, the server's environment config."""

    __tablename__ = "settings"
    __table_args__ = (
        CheckConstraint("open_on_start IN ('home', 'tasks', 'calendar')", name="open_on_start"),
        CheckConstraint("time_format IN ('12h', '24h')", name="time_format"),
        CheckConstraint("day_ends_at BETWEEN 0 AND 4", name="day_ends_at"),
        CheckConstraint("theme IN ('system', 'light', 'dark')", name="theme"),
        CheckConstraint("week_starts_on BETWEEN 0 AND 6", name="week_starts_on"),
        CheckConstraint("length(timezone) BETWEEN 1 AND 64", name="timezone_length"),
    )

    # The key: one row per user.
    user_id: Mapped[str] = mapped_column(Text, primary_key=True)
    open_on_start: Mapped[str] = mapped_column(Text, default="home", server_default="home")
    time_format: Mapped[str] = mapped_column(Text, default="12h", server_default="12h")
    day_ends_at: Mapped[int] = mapped_column(default=0, server_default="0")
    theme: Mapped[str] = mapped_column(Text, default="system", server_default="system")
    # An IANA zone name ("Asia/Manila"); "today" and "now" are read in it.
    timezone: Mapped[str] = mapped_column(Text, default="UTC", server_default="UTC")
    # 0 is Monday, as in Python's `date.weekday()`.
    week_starts_on: Mapped[int] = mapped_column(default=0, server_default="0")
    # Optional sidebar modules switched on or off, by key.
    enabled_modules: Mapped[dict[str, bool]] = mapped_column(
        JSONB, default=dict, server_default=text("'{}'::jsonb")
    )
    # Whether the starter workspace was added (at most once).
    onboarding_seeded: Mapped[bool] = mapped_column(default=False, server_default=false())
    # When the welcome dialog was finished; NULL shows it on the next load.
    onboarded_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )
