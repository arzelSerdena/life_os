"""Importing an `.ics` calendar file as events, once (not a subscription).

Times are converted to the user's time zone (`clock.timezone()`) and stored as the floating
local times events use; times with a Windows zone name ("Pacific Standard Time") are read
as the matching IANA zone. All-day events keep their dates. Repeating events keep their
rule: UNTIL and COUNT become `repeat_ends_on`, EXDATEs become cancelled occurrences, and
RECURRENCE-ID overrides become one-off changes.

Each event keeps its UID (`Event.ical_uid`), so importing a file again skips what is
already there, Trash included; our own exports' UIDs (`<id>@evern`) match the events they
came from. An event that can't be read is skipped and counted as a warning; the rest still
import.
"""

import hashlib
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, tzinfo
from typing import cast
from uuid import UUID

from dateutil.rrule import rrule, rrulestr
from icalendar import Calendar
from icalendar import Event as VEvent
from icalendar.prop import vDDDTypes, vRecur
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app import clock, rrules
from app.errors import UnprocessableError
from app.models import Event, EventException
from app.models.base import utc_now
from app.models.soft_delete import INCLUDE_DELETED
from app.services.ownership import resolve_owner

OWN_UID_SUFFIX = "@evern"
MAX_EVENTS = 5000
MAX_COUNT = 5000
MAX_MESSAGES = 20
NO_TITLE = "(No title)"
_OWN_UID = re.compile(
    r"^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"
    + re.escape(OWN_UID_SUFFIX)
    + "$"
)


@dataclass
class IcsImportResult:
    imported: int = 0
    # Events already here (same UID), so left alone.
    duplicates: int = 0
    # Events that couldn't be read and were skipped.
    warnings: int = 0
    messages: list[str] = field(default_factory=list)

    def warn(self, message: str) -> None:
        self.warnings += 1
        if len(self.messages) < MAX_MESSAGES:
            self.messages.append(message)


@dataclass(frozen=True)
class _Timing:
    start_date: date
    end_date: date | None
    start_time: time | None
    end_time: time | None

    @property
    def last_day(self) -> date:
        return self.end_date or self.start_date


class _Skip(ValueError):
    """An event this import can't take; the message says why."""


def own_uid(event_id: UUID) -> str:
    """The UID our exports and feed give an event made here."""
    return f"{event_id}{OWN_UID_SUFFIX}"


def import_ics(session: Session, content: str, life_area_id: UUID | None) -> IcsImportResult:
    """Add the file's events to a life area, or to the Inbox with no area."""
    owner = resolve_owner(
        session, life_area_id=life_area_id, project_id=None, section_id=None, allow_inbox=True
    )
    components = _read(content)
    result = IcsImportResult()
    series: dict[str, VEvent] = {}
    overrides: dict[str, list[VEvent]] = {}
    for component in components:
        uid = _uid(component)
        if component.get("RECURRENCE-ID") is not None:
            overrides.setdefault(uid, []).append(component)
        elif uid in series:
            result.duplicates += 1
        else:
            series[uid] = component
    # An override whose series isn't in the file is imported as an event of its own.
    for uid, changed in overrides.items():
        if uid not in series:
            series[uid] = changed[0]
            overrides[uid] = []
    if len(series) > MAX_EVENTS:
        raise UnprocessableError(f"Import at most {MAX_EVENTS} events at a time.")

    known = _known_uids(session, series.keys())
    zone = clock.timezone()
    for uid, component in series.items():
        if uid in known:
            result.duplicates += 1
            continue
        title = _title(component)
        try:
            event = _event(component, zone)
            event.exceptions = _exceptions(component, overrides.get(uid, []), event, zone)
        except (_Skip, ValueError, TypeError, KeyError, AttributeError) as error:
            result.warn(f"Skipped “{title}”: {_reason(error)}")
            continue
        event.ical_uid = uid
        event.life_area_id = owner.life_area_id
        try:
            with session.begin_nested():
                session.add(event)
                session.flush()
        except DBAPIError:
            result.warn(f"Skipped “{title}”: its dates or times don't fit together.")
            continue
        result.imported += 1
    session.commit()
    return result


# ---------- Reading the file ----------


def _read(content: str) -> list[VEvent]:
    text = content.lstrip("﻿")
    if "BEGIN:VCALENDAR" not in text.upper():
        raise UnprocessableError("That file isn't an .ics calendar.")
    try:
        calendars = Calendar.from_ical(text, multiple=True)
    except ValueError as error:
        raise UnprocessableError("That .ics file couldn't be read.") from error
    return [
        cast(VEvent, component) for calendar in calendars for component in calendar.walk("VEVENT")
    ]


def _uid(component: VEvent) -> str:
    uid = str(component.get("UID") or "").strip()
    if uid:
        return uid[:500]
    # No UID (against the standard): one made from the event's content still dedupes.
    parts = [str(component.get(name) or "") for name in ("SUMMARY", "DTSTART", "RRULE")]
    return "no-uid-" + hashlib.sha256("|".join(parts).encode()).hexdigest()[:32]


def _known_uids(session: Session, uids: Iterable[str]) -> set[str]:
    """The UIDs among `uids` already here: imported ones, and our own events' ids."""
    wanted = list(uids)
    found = {
        uid
        for uid in session.scalars(
            select(Event.ical_uid)
            .where(Event.ical_uid.in_(wanted))
            .execution_options(**INCLUDE_DELETED)
        )
        if uid is not None
    }
    own = {UUID(match[1]): uid for uid in wanted if (match := _OWN_UID.match(uid))}
    if own:
        ids = session.scalars(
            select(Event.id).where(Event.id.in_(own)).execution_options(**INCLUDE_DELETED)
        )
        found |= {own[event_id] for event_id in ids}
    return found


# ---------- One event ----------


def _event(component: VEvent, zone: tzinfo) -> Event:
    timing = _timing(component, zone)
    rule, ends_on = _rule(component, timing.start_date, zone)
    cancelled = str(component.get("STATUS") or "").upper() == "CANCELLED"
    return Event(
        title=_title(component),
        notes=_text(component, "DESCRIPTION", 50_000),
        location=_text(component, "LOCATION", 300),
        start_date=timing.start_date,
        end_date=timing.end_date,
        start_time=timing.start_time,
        end_time=timing.end_time,
        rrule=rule,
        repeat_ends_on=ends_on,
        cancelled_at=utc_now() if cancelled else None,
    )


def _title(component: VEvent) -> str:
    return _text(component, "SUMMARY", 200) or NO_TITLE


def _text(component: VEvent, name: str, limit: int) -> str | None:
    value = component.get(name)
    if isinstance(value, list):
        value = value[0] if value else None
    text = str(value or "").strip()
    return text[:limit].strip() or None


def _timing(component: VEvent, zone: tzinfo) -> _Timing:
    if component.get("DTSTART") is None:
        raise _Skip("it has no start.")
    start: date | datetime = component.start
    end: date | datetime = component.end
    if not isinstance(start, datetime):
        # All day: DTEND is the day after the last one.
        last = (end if not isinstance(end, datetime) else end.date()) - timedelta(days=1)
        return _Timing(start, last if last > start else None, None, None)

    begins = _local(start, zone)
    ends = _local(end, zone) if isinstance(end, datetime) else begins
    start_time = begins.time().replace(second=0, microsecond=0)
    if ends <= begins:
        return _Timing(begins.date(), None, start_time, None)
    end_time = ends.time().replace(second=0, microsecond=0)
    if ends.date() == begins.date():
        return _Timing(begins.date(), None, start_time, max(end_time, start_time))
    if ends.date() == begins.date() + timedelta(days=1) and ends.time() == time():
        # Ends at midnight: the same evening, not the next day.
        return _Timing(begins.date(), None, start_time, time(23, 59))
    return _Timing(begins.date(), ends.date(), start_time, end_time)


def _local(moment: datetime, zone: tzinfo) -> datetime:
    """A time as the user's floating local time. Floating times stay as they are."""
    if moment.tzinfo is None:
        return moment
    return moment.astimezone(zone).replace(tzinfo=None)


def _day(value: date | datetime, zone: tzinfo) -> date:
    return _local(value, zone).date() if isinstance(value, datetime) else value


def _rule(component: VEvent, start: date, zone: tzinfo) -> tuple[str | None, date | None]:
    """Our rule and repeat end for the event's first RRULE: no UNTIL or COUNT in the rule."""
    found = component.rrules
    if not found:
        return None, None
    parts = {key: value for key, value in dict(found[0]).items() if key != "WKST"}
    until, count = parts.pop("UNTIL", None), parts.pop("COUNT", None)
    try:
        rule = rrules.normalize(vRecur(parts).to_ical().decode())
    except ValueError as error:
        raise _Skip(f"its repeat rule isn't supported ({error}).") from error
    ends_on = None
    if until:
        ends_on = _day(until[0], zone)
    elif count:
        times = min(int(count[0]), MAX_COUNT)
        series = cast(
            rrule, rrulestr(f"{rule};COUNT={times}", dtstart=datetime.combine(start, time()))
        )
        ends_on = list(series)[-1].date()
    if ends_on is not None and ends_on < start:
        raise _Skip("it stops repeating before it starts.")
    return rule, ends_on


def _exceptions(
    component: VEvent, changed: list[VEvent], event: Event, zone: tzinfo
) -> list[EventException]:
    """EXDATEs as cancelled occurrences, and RECURRENCE-ID overrides as one-off changes."""
    if event.rrule is None:
        return []
    found: dict[date, EventException] = {}
    for moment in component.exdates:
        day = _day(moment, zone)
        if _in_series(event, day):
            found[day] = EventException(occurrence_date=day, is_cancelled=True)
    for override in changed:
        try:
            original = cast(vDDDTypes, override["RECURRENCE-ID"]).dt
            if not isinstance(original, date):
                continue
            day = _day(original, zone)
            if not _in_series(event, day):
                continue
            found[day] = _override(override, event, day, zone)
        except _Skip, ValueError, TypeError, KeyError, AttributeError:
            continue  # a broken change leaves that occurrence as the series has it
    return list(found.values())


def _override(override: VEvent, event: Event, day: date, zone: tzinfo) -> EventException:
    exception = EventException(occurrence_date=day)
    if str(override.get("STATUS") or "").upper() == "CANCELLED":
        exception.is_cancelled = True
        return exception
    timing = _timing(override, zone)
    length = (event.end_date - event.start_date) if event.end_date else timedelta(0)
    if timing.start_date != day:
        exception.start_date = timing.start_date
    if timing.last_day != timing.start_date + length:
        exception.end_date = timing.last_day
    if timing.start_time is None and event.start_time is not None:
        exception.is_all_day = True
    else:
        if timing.start_time != event.start_time:
            exception.start_time = timing.start_time
        if timing.end_time != event.end_time:
            exception.end_time = timing.end_time
    for name, attribute, limit in (
        ("SUMMARY", "title", 200),
        ("DESCRIPTION", "notes", 50_000),
        ("LOCATION", "location", 300),
    ):
        value = _text(override, name, limit)
        if value is not None and value != getattr(event, attribute):
            setattr(exception, attribute, value)
    return exception


def _in_series(event: Event, day: date) -> bool:
    return day >= event.start_date and (event.repeat_ends_on is None or day <= event.repeat_ends_on)


def _reason(error: Exception) -> str:
    if isinstance(error, _Skip):
        return str(error)
    return "part of it couldn't be read."
