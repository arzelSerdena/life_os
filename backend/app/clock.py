"""The app's idea of "today" and "now", in the current user's time zone. Tests replace
these to pin the time.

The settings live in ContextVars, so concurrent requests from different users never see
each other's. `app.main` sets them from the user's settings at the start of every request,
in the request's own context; the endpoint runs in a copy of that context.

"Today" follows the `day_ends_at` setting: until that hour, the previous date is still
today.
"""

from contextvars import ContextVar
from datetime import UTC, date, datetime, timedelta, tzinfo
from functools import lru_cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_TIMEZONE = "UTC"

_user_tz: ContextVar[str] = ContextVar("user_tz", default=DEFAULT_TIMEZONE)
_day_ends_at: ContextVar[int] = ContextVar("day_ends_at", default=0)
_week_starts_on: ContextVar[int] = ContextVar("week_starts_on", default=0)


@lru_cache(maxsize=512)
def zone(name: str) -> tzinfo:
    """The zone for an IANA name. Raises `ZoneInfoNotFoundError` for an unknown one."""
    if name == "UTC":
        return UTC
    return ZoneInfo(name)


def is_timezone(name: str | None) -> bool:
    """Whether `name` is an IANA zone this server knows ("Asia/Manila", "UTC")."""
    if not name or len(name) > 64:
        return False
    try:
        zone(name)
    except ZoneInfoNotFoundError, ValueError:
        return False
    return True


def use_settings(*, timezone: str, day_ends_at: int, week_starts_on: int) -> None:
    """Make this context's clock follow one user's settings."""
    _user_tz.set(timezone if is_timezone(timezone) else DEFAULT_TIMEZONE)
    _day_ends_at.set(day_ends_at)
    _week_starts_on.set(week_starts_on)


def set_day_ends_at(hour: int) -> None:
    """Set the hour (0 to 4) at which one day ends and the next begins."""
    _day_ends_at.set(hour)


def set_timezone(name: str) -> None:
    _user_tz.set(name)


def day_ends_at() -> int:
    return _day_ends_at.get()


def week_starts_on() -> int:
    """0 is Monday, as in `date.weekday()`."""
    return _week_starts_on.get()


def timezone() -> tzinfo:
    return zone(_user_tz.get())


def today() -> date:
    """The user's calendar date, shifted by `day_ends_at`."""
    return (now() - timedelta(hours=_day_ends_at.get())).date()


def now() -> datetime:
    """The user's wall-clock time, naive. Event times are floating local times."""
    return datetime.now(timezone()).replace(tzinfo=None)


def local_date(moment: datetime) -> date:
    """The day a naive UTC timestamp counts for: its date in the user's zone, shifted by
    `day_ends_at` like `today()`, so a task done at 1 AM before a 2 AM day end counts for
    the day before."""
    local = moment.replace(tzinfo=UTC).astimezone(timezone()).replace(tzinfo=None)
    return (local - timedelta(hours=_day_ends_at.get())).date()
