from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, Integer, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class AppSettings(Base):
    """The one row (id = 1) of app settings. Named so it doesn't clash with
    `app.config.Settings`, the server's environment config. Keeps a plain integer key."""

    __tablename__ = "settings"
    __table_args__ = (
        CheckConstraint("id = 1", name="single_row"),
        CheckConstraint("open_on_start IN ('home', 'tasks', 'calendar')", name="open_on_start"),
        CheckConstraint("time_format IN ('12h', '24h')", name="time_format"),
        CheckConstraint("day_ends_at BETWEEN 0 AND 4", name="day_ends_at"),
        CheckConstraint("theme IN ('system', 'light', 'dark')", name="theme"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    open_on_start: Mapped[str] = mapped_column(Text, default="home", server_default="home")
    time_format: Mapped[str] = mapped_column(Text, default="12h", server_default="12h")
    day_ends_at: Mapped[int] = mapped_column(default=0, server_default="0")
    theme: Mapped[str] = mapped_column(Text, default="system", server_default="system")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now()
    )
